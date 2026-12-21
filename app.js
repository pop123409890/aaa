'use strict';
const API_BASE = 'http://127.0.0.1:8443';
const LOGIN_KEY = 'dverkaru_login';
const PASSWORD_KEY = 'dverkaru_password';
const page = document.body.dataset.page || 'home';

let authMode = 'login';
let pendingAction = null;
let selectedRating = 5;
let currentTab = 'cart';
let catalogObserver = null;
let accountNotice = '';
let accountState = defaultAccount();
let accountReady = false;
let accountPromise = null;
let accountError = '';

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => Array.from(document.querySelectorAll(selector));

function defaultAccount() {
    return { favorites: [], cart: [], purchases: [], reviews: [] };
}

function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, (character) => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    })[character]);
}

function money(value) {
    return Number(value).toLocaleString('ru-RU') + ' ₽';
}

function formatDate(iso) {
    const date = new Date(iso);
    return isNaN(date.getTime()) ? '' : date.toLocaleDateString('ru-RU');
}

function productById(id) {
    return PRODUCTS.find((product) => product.id === id);
}
//данные для входа
function getLogin() {
    return localStorage.getItem(LOGIN_KEY) || '';
}

function getPassword() {
    return localStorage.getItem(PASSWORD_KEY) || '';
}
function hasCredentials() {
    return Boolean(getLogin() && getPassword());
}
function setCredentials(login, password) {
    localStorage.setItem(LOGIN_KEY, login);
    localStorage.setItem(PASSWORD_KEY, password);
    accountReady = false;
    accountError = '';
    accountState = defaultAccount();
}
function clearCredentials() {
    localStorage.removeItem(LOGIN_KEY);
    localStorage.removeItem(PASSWORD_KEY);
    accountReady = true;
    accountError = '';
    accountNotice = '';
    accountState = defaultAccount();
}
function authHeader() {
    if (!hasCredentials()) return '';
    const bytes = new TextEncoder().encode(getLogin() + ':' + getPassword());
    let binary = '';
    bytes.forEach((byte) => { binary += String.fromCharCode(byte); });
    return 'Basic ' + btoa(binary);
}
async function api(path, options = {}) {
    const headers = Object.assign({}, options.headers || {});
    if (options.body && !headers['Content-Type']) {
        headers['Content-Type'] = 'application/json';
    }
    const authorization = authHeader();
    if (authorization) headers['Authorization'] = authorization;
    let response;
    try {
        response = await fetch(API_BASE + path, Object.assign({}, options, { headers }));
    } catch (error) {
        throw new Error('Не удалось связаться с сервером. Запустите python aa.py.');
    }
    const raw = await response.text();
    let data = null;
    try {
        data = raw ? JSON.parse(raw) : null;
    } catch (error) {
        data = raw;
    }
    if (!response.ok) {
        if (response.status === 401) {
            clearCredentials();
            renderAuthSlot();
        }
        const detail = data && data.detail ? data.detail : 'Ошибка сервера';
        throw new Error(detail);
    }
    return data;
}
async function loadAccount(force = false) {
    if (!hasCredentials()) {
        accountState = defaultAccount();
        accountReady = true;
        accountError = '';
        return accountState;
    }
    if (accountReady && !force) return accountState;
    if (accountPromise && !force) return accountPromise;
    accountError = '';
    accountPromise = api('/account')
        .then((data) => {
            if (data.login) localStorage.setItem(LOGIN_KEY, data.login);
            accountState = {
                favorites: Array.isArray(data.favorites) ? data.favorites : [],
                cart: Array.isArray(data.cart) ? data.cart : [],
                purchases: Array.isArray(data.purchases) ? data.purchases : [],
                reviews: Array.isArray(data.reviews) ? data.reviews : []
            };
            accountReady = true;
            return accountState;
        })
        .catch((error) => {
            accountState = defaultAccount();
            accountReady = false;
            accountError = error.message;
            throw error;
        })
        .finally(() => {
            accountPromise = null;
        });
    return accountPromise;
}
function isFavorite(id) {
    return accountState.favorites.includes(id);
}
function cartQuantity(id) {
    const item = accountState.cart.find((entry) => entry.product_id === id);
    return item ? item.quantity : 0;
}

//шапка+вход/регистрация
function renderAuthSlot() {
    const slot = $('#authSlot');
    if (!slot) return;
    if (hasCredentials()) {
        slot.innerHTML = '<a class="btn" href="account.html">аккаунт</a>';
    } else {
        slot.innerHTML = '<button class="btn" type="button" data-auth-open>вход/регистрация</button>';
    }
}
function ensureAuthModal() {
    if ($('#authModal')) return;
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.id = 'authModal';
    overlay.hidden = true;
    overlay.innerHTML = `
        <div class="modal-card" role="dialog" aria-modal="true" aria-label="Вход и регистрация">
            <button class="modal-close" type="button" aria-label="Закрыть">×</button>
            <h2>личный кабинет</h2>
            <div class="auth-tabs">
                <button class="auth-tab active" type="button" data-mode="login">вход</button>
                <button class="auth-tab" type="button" data-mode="register">регистрация</button>
            </div>
            <form class="auth-form" id="authForm">
                <input id="authLoginInput" type="text" placeholder="логин" autocomplete="username">
                <input id="authPasswordInput" type="password" placeholder="пароль" autocomplete="current-password">
                <p class="auth-message" id="authMessage"></p>
                <button class="btn" type="submit" id="authSubmit">войти</button>
            </form>
        </div>`;
    document.body.appendChild(overlay);
}
function setAuthMode(mode) {
    authMode = mode;
    $$('.auth-tab').forEach((tab) => tab.classList.toggle('active', tab.dataset.mode === mode));
    const submit = $('#authSubmit');
    if (submit) submit.textContent = mode === 'register' ? 'зарегистрироваться' : 'войти';
    const message = $('#authMessage');
    if (message) message.textContent = '';
}
function openAuthModal(message, mode) {
    ensureAuthModal();
    setAuthMode(mode || 'login');
    const overlay = $('#authModal');
    overlay.hidden = false;
    $('#authMessage').textContent = message || '';
    $('#authLoginInput').focus();
}
function closeAuthModal(clearPending) {
    const overlay = $('#authModal');
    if (!overlay) return;
    overlay.hidden = true;
    const message = $('#authMessage');
    if (message) message.textContent = '';
    if (clearPending) pendingAction = null;
}
async function submitAuth() {
    const login = $('#authLoginInput').value.trim();
    const password = $('#authPasswordInput').value.trim();
    const message = $('#authMessage');

    if (!login || !password) {
        message.textContent = 'Введите логин и пароль.';
        return;
    }
    message.textContent = 'Подождите...';
    const endpoint = authMode === 'register' ? '/auth/register' : '/auth/login';
    try {
        const data = await api(endpoint, {
            method: 'POST',
            body: JSON.stringify({ login, password })
        });
        setCredentials(login, password);
        await finishAuth(authMode === 'register' ? 'Вы зарегистрировались :)' : 'Вы вошли в аккаунт :)');
    } catch (error) {
        message.textContent = error.message;
    }
}
async function finishAuth(message) {
    const action = pendingAction;
    closeAuthModal(false);
    renderAuthSlot();
    try {
        await loadAccount(true);
    } catch (error) {
        accountError = error.message;
    }
    if (page === 'product') renderProduct();
    if (page === 'account') renderAccount();
    const productMessage = $('#productMessage');
    if (productMessage) productMessage.textContent = message;
    if (action) {
        pendingAction = null;
        await action();
    }
}
async function logout() {
    try {
        await api('/auth/logout', { method: 'POST' });
    } catch (error) {
    }
    clearCredentials();
    renderAuthSlot();
    if (page === 'account') renderAccount();
    if (page === 'product') renderProduct();
}

// каталог
function productCard(product) {
    return `
        <a class="product-card" href="product.html?id=${product.id}">
            <img src="${product.image}" alt="${escapeHtml(product.name)}" loading="lazy">
            <span class="product-card__name">${escapeHtml(product.name)}</span>
            <span class="product-card__price">${product.priceText}</span>
        </a>`;
}
function renderCategoryNav() {
    const nav = $('#categoryNav');
    if (!nav) return;
    nav.innerHTML = CATEGORIES.map((category) => `
        <button class="category-btn" type="button" data-category="${category.id}">
            ${category.name}<span class="count">${category.count}</span>
        </button>`).join('');
}
function setActiveCategory(id) {
    $$('.category-btn').forEach((button) => button.classList.toggle('active', button.dataset.category === id));
}
function renderCatalog(query) {
    const content = $('#catalogContent');
    if (!content) return;
    if (catalogObserver) {
        catalogObserver.disconnect();
        catalogObserver = null;
    }
    const normalized = (query || '').trim().toLowerCase();
    if (normalized) {
        const found = PRODUCTS.filter((product) =>
            (product.name + ' ' + product.category).toLowerCase().includes(normalized)
        );
        content.innerHTML = `
            <section class="catalog-section">
                <h2>поиск: ${escapeHtml(query)} <small>${found.length} товаров</small></h2>
                ${found.length
                    ? `<div class="product-grid">${found.map(productCard).join('')}</div>`
                    : '<div class="empty-result">Ничего не нашлось. Попробуйте другой запрос или <a href="catalog.html">откройте весь каталог</a>.</div>'}
            </section>`;
        setActiveCategory(null);
        return;
    }
    content.innerHTML = CATEGORIES.map((category) => {
        const items = PRODUCTS.filter((product) => product.categoryId === category.id);
        return `
            <section class="catalog-section" id="cat-${category.id}" data-category="${category.id}">
                <h2>${category.name} <small>${category.count} товаров</small></h2>
                <div class="product-grid">${items.map(productCard).join('')}</div>
            </section>`;
    }).join('');
    setActiveCategory(CATEGORIES[0].id);
    if (window.IntersectionObserver) {
        catalogObserver = new IntersectionObserver((entries) => {
            const visible = entries.filter((entry) => entry.isIntersecting)
                .sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
            if (visible) setActiveCategory(visible.target.dataset.category);
        }, { rootMargin: '-100px 0px -60% 0px', threshold: [0, 0.1, 0.5] });
        $$('.catalog-section').forEach((section) => catalogObserver.observe(section));
    }
}
function initCatalog() {
    renderCategoryNav();
    const input = $('[data-search-form] input');
    const query = new URLSearchParams(location.search).get('q') || '';
    if (input) input.value = query;
    renderCatalog(query);
    if (input) {
        input.addEventListener('input', () => {
            const value = input.value.trim();
            renderCatalog(value);
            history.replaceState(null, '', value ? 'catalog.html?q=' + encodeURIComponent(value) : 'catalog.html');
        });
    }
}
//карточка товара
function renderProduct() {
    const root = $('#productRoot');
    if (!root) return;
    const id = new URLSearchParams(location.search).get('id');
    const product = productById(id);

    if (!product) {
        root.innerHTML = '<div class="empty"><p>Товар не найден.</p><a class="btn" href="catalog.html">вернуться в каталог</a></div>';
        return;
    }
    document.title = product.name + ' — дверкару';
    const crumb = $('#crumbName');
    if (crumb) crumb.textContent = product.name;
    const favorite = isFavorite(product.id);
    const quantity = cartQuantity(product.id);
    root.innerHTML = `
        <div class="product-layout">
            <div class="product-image">
                <img src="${product.image}" alt="${escapeHtml(product.name)}">
            </div>
            <div class="product-panel">
                <h1>${escapeHtml(product.name)}</h1>
                <div class="product-price">${product.priceText}</div>
                <p class="product-description">${escapeHtml(product.description)}</p>
                <ul class="specs">
                    ${product.specs.map((spec) => `<li><span>${escapeHtml(spec.label)}</span><span>${escapeHtml(spec.value)}</span></li>`).join('')}
                </ul>
                <div class="product-actions">
                    <button class="btn" type="button" data-fav="${product.id}">${favorite ? 'в избранном ✓' : 'в избранное'}</button>
                    <button class="btn" type="button" data-cart="${product.id}">${quantity ? 'в корзине (' + quantity + ')' : 'в корзину'}</button>
                </div>
                <p class="action-message" id="productMessage"></p>
            </div>
        </div>`;
}
function refreshProduct(id, message) {
    if (page !== 'product') return;
    const currentId = new URLSearchParams(location.search).get('id');
    if (currentId !== id) return;
    renderProduct();
    const element = $('#productMessage');
    if (element) element.textContent = message;
}
async function handleFavoriteClick(id) {
    if (!hasCredentials()) {
        openAuthModal('Войдите или зарегистрируйтесь, чтобы добавить товар в избранное.', 'login');
        pendingAction = () => handleFavoriteClick(id);
        return;
    }
    try {
        const active = isFavorite(id);
        await api('/favorites/' + encodeURIComponent(id), { method: active ? 'DELETE' : 'PUT' });
        await loadAccount(true);
        refreshProduct(id, active ? 'Товар удалён из избранного.' : 'Товар добавлен в избранное.');
    } catch (error) {
        refreshProduct(id, error.message);
    }
}
async function handleCartClick(id) {
    if (!hasCredentials()) {
        openAuthModal('Войдите или зарегистрируйтесь, чтобы добавить товар в корзину.', 'login');
        pendingAction = () => handleCartClick(id);
        return;
    }
    try {
        await api('/cart/' + encodeURIComponent(id), { method: 'POST' });
        await loadAccount(true);
        refreshProduct(id, 'Товар добавлен в корзину.');
    } catch (error) {
        refreshProduct(id, error.message);
    }
}

// личный кабинет
function cartPanel() {
    const rows = accountState.cart
        .map((item) => ({ product: productById(item.product_id), quantity: item.quantity }))
        .filter((row) => row.product && row.quantity > 0);
    if (!rows.length) {
        return '<div class="empty"><p>Корзина пока пуста.</p><a class="btn" href="catalog.html">перейти в каталог</a></div>';
    }
    const total = rows.reduce((sum, row) => sum + row.product.price * row.quantity, 0);
    return `
        ${rows.map((row) => `
            <div class="item-row" data-id="${row.product.id}">
                <img class="thumb" src="${row.product.image}" alt="${escapeHtml(row.product.name)}">
                <div>
                    <div class="row-name">${escapeHtml(row.product.name)}</div>
                    <div class="row-meta">${escapeHtml(row.product.category)}</div>
                </div>
                <div class="qty">
                    <button type="button" data-qty="-1" aria-label="Уменьшить">−</button>
                    <span>${row.quantity}</span>
                    <button type="button" data-qty="1" aria-label="Увеличить">+</button>
                </div>
                <div>
                    <div class="row-price">${money(row.product.price * row.quantity)}</div>
                    <button class="link-btn" type="button" data-remove-cart>убрать</button>
                </div>
            </div>`).join('')}
        <div class="cart-total">
            <span>Итого: ${money(total)}</span>
            <button class="btn" type="button" id="checkoutBtn">оформить покупку</button>
        </div>`;
}
function favoritesPanel() {
    const items = accountState.favorites.map(productById).filter(Boolean);
    if (!items.length) {
        return '<div class="empty"><p>В избранном пока пусто.</p><a class="btn" href="catalog.html">выбрать мебель</a></div>';
    }
    return items.map((product) => `
        <div class="item-row" data-id="${product.id}">
            <img class="thumb" src="${product.image}" alt="${escapeHtml(product.name)}">
            <div>
                <div class="row-name">${escapeHtml(product.name)}</div>
                <div class="row-meta">${escapeHtml(product.category)}</div>
            </div>
            <div class="row-price">${product.priceText}</div>
            <div>
                <button class="link-btn" type="button" data-fav-to-cart>в корзину</button>
                <button class="link-btn" type="button" data-remove-fav>убрать</button>
            </div>
        </div>`).join('');
}
function purchasesPanel() {
    if (!accountState.purchases.length) {
        return '<div class="empty"><p>Покупок пока нет. Оформите заказ из корзины - он появится здесь.</p></div>';
    }
    return accountState.purchases.map((purchase) => {
        const product = productById(purchase.product_id);
        if (!product) return '';
        return `
            <div class="item-row" data-id="${product.id}">
                <img class="thumb" src="${product.image}" alt="${escapeHtml(product.name)}">
                <div>
                    <div class="row-name">${escapeHtml(product.name)}</div>
                    <div class="row-meta">${formatDate(purchase.created_at)} · ${purchase.quantity} шт.</div>
                </div>
                <div class="row-price">${money(purchase.price * purchase.quantity)}</div>
                <div></div>
            </div>`;
    }).join('');
}
function reviewsPanel() {
    const options = '<option value="">общий отзыв</option>' + PRODUCTS.map((product) =>
        `<option value="${product.id}">${escapeHtml(product.name)}</option>`).join('');
    const stars = [1, 2, 3, 4, 5].map((value) =>
        `<button type="button" data-rating="${value}" class="${value <= selectedRating ? 'selected' : ''}" aria-label="${value} звёзд">★</button>`).join('');
    const reviews = accountState.reviews.length
        ? accountState.reviews.map((review) => {
            const product = review.product_id ? productById(review.product_id) : null;
            return `
                <div class="review-item">
                    <div class="review-stars">${'★'.repeat(review.rating)}${'☆'.repeat(5 - review.rating)}</div>
                    <div>${escapeHtml(review.text)}</div>
                    <div class="review-meta">${product ? escapeHtml(product.name) + ' · ' : ''}${formatDate(review.created_at)}</div>
                </div>`;
        }).join('')
        : '<div class="empty"><p>Вы ещё не оставляли отзывы.</p></div>';
    return `
        <form class="review-form" id="reviewForm">
            <div class="rating">${stars}</div>
            <select name="product">${options}</select>
            <textarea name="text" placeholder="Расскажите, что понравилось..."></textarea>
            <button class="btn" type="submit">оставить отзыв</button>
            <p class="notice" id="reviewNotice"></p>
        </form>
        <div>${reviews}</div>`;
}
function updateAccountTabs() {
    $$('.tab-btn').forEach((button) => button.classList.toggle('active', button.dataset.tab === currentTab));
    $$('.tab-panel').forEach((panel) => { panel.hidden = panel.dataset.panel !== currentTab; });
}
function renderAccount() {
    const root = $('#accountRoot');
    if (!root) return;
    if (!hasCredentials()) {
        root.innerHTML = `
            <div class="account-card">
                <h1>личный кабинет</h1>
                <div class="empty" style="margin-top:20px">
                    <p>Чтобы посмотреть корзину, избранное, покупки и оставить отзыв, нужно войти или зарегистрироваться</p>
                    <button class="btn" type="button" data-auth-open>вход/регистрация</button>
                    <a class="btn btn-soft" href="catalog.html">в каталог</a>
                </div>
            </div>`;
        return;
    }
    if (!accountReady) {
        root.innerHTML = `
            <div class="account-card">
                <h1>личный кабинет</h1>
                <div class="empty" style="margin-top:20px">
                    <p>${accountError ? escapeHtml(accountError) : 'Загружаем данные с сервера...'}</p>
                    ${accountError ? '<button class="btn" type="button" data-retry-account>повторить</button>' : ''}
                </div>
            </div>`;
        return;
    }
    root.innerHTML = `
        <div class="account-card">
            <div class="account-top">
                <h1>аккаунт: ${escapeHtml(getLogin())}</h1>
                <button class="link-btn" type="button" id="logoutBtn">выйти</button>
            </div>
            <p class="notice" id="accountNotice">${escapeHtml(accountNotice)}</p>
            <div class="account-tabs">
                <button class="tab-btn" type="button" data-tab="cart">корзина</button>
                <button class="tab-btn" type="button" data-tab="favorites">избранное</button>
                <button class="tab-btn" type="button" data-tab="purchases">покупки</button>
                <button class="tab-btn" type="button" data-tab="reviews">отзывы</button>
            </div>
            <div class="tab-panel" data-panel="cart">${cartPanel()}</div>
            <div class="tab-panel" data-panel="favorites">${favoritesPanel()}</div>
            <div class="tab-panel" data-panel="purchases">${purchasesPanel()}</div>
            <div class="tab-panel" data-panel="reviews">${reviewsPanel()}</div>
        </div>`;
    updateAccountTabs();
}
function setAccountNotice(message) {
    accountNotice = message;
    const element = $('#accountNotice');
    if (element) element.textContent = message;
}
async function changeCartQuantity(id, delta) {
    const item = accountState.cart.find((entry) => entry.product_id === id);
    const next = (item ? item.quantity : 0) + delta;
    try {
        await api('/cart/' + encodeURIComponent(id), {
            method: 'PUT',
            body: JSON.stringify({ quantity: next })
        });
        await loadAccount(true);
        accountNotice = '';
        renderAccount();
    } catch (error) {
        setAccountNotice(error.message);
        renderAccount();
    }
}
async function removeFromCart(id) {
    try {
        await api('/cart/' + encodeURIComponent(id), { method: 'DELETE' });
        await loadAccount(true);
        accountNotice = '';
        renderAccount();
    } catch (error) {
        setAccountNotice(error.message);
        renderAccount();
    }
}
async function removeFromFavorites(id) {
    try {
        await api('/favorites/' + encodeURIComponent(id), { method: 'DELETE' });
        await loadAccount(true);
        accountNotice = '';
        renderAccount();
    } catch (error) {
        setAccountNotice(error.message);
        renderAccount();
    }
}
async function addFavoriteToCart(id) {
    try {
        await api('/cart/' + encodeURIComponent(id), { method: 'POST' });
        await loadAccount(true);
        currentTab = 'cart';
        accountNotice = '';
        renderAccount();
    } catch (error) {
        setAccountNotice(error.message);
        renderAccount();
    }
}
async function checkout() {
    try {
        await api('/checkout', { method: 'POST' });
        await loadAccount(true);
        currentTab = 'purchases';
        accountNotice = 'Покупка оформлена. Спасибо за заказ!';
        renderAccount();
    } catch (error) {
        setAccountNotice(error.message);
        renderAccount();
    }
}
async function submitReview(form) {
    const text = form.querySelector('textarea').value.trim();
    if (!text) {
        $('#reviewNotice').textContent = 'Напишите пару слов о покупке.';
        return;
    }
    try {
        await api('/reviews', {
            method: 'POST',
            body: JSON.stringify({
                product_id: form.querySelector('select').value || null,
                rating: selectedRating,
                text
            })
        });
        await loadAccount(true);
        currentTab = 'reviews';
        accountNotice = 'Отзыв добавлен.';
        renderAccount();
    } catch (error) {
        $('#reviewNotice').textContent = error.message;
    }
}
//обработчики
document.addEventListener('click', async (event) => {
    const authOpen = event.target.closest('[data-auth-open]');
    if (authOpen) {
        event.preventDefault();
        openAuthModal(authOpen.dataset.message || '', authOpen.dataset.mode || 'login');
        return;
    }
    if (event.target.id === 'authModal' || event.target.closest('.modal-close')) {
        closeAuthModal(true);
        return;
    }
    const authTab = event.target.closest('.auth-tab');
    if (authTab) {
        setAuthMode(authTab.dataset.mode);
        return;
    }
    const categoryButton = event.target.closest('.category-btn');
    if (categoryButton) {
        const id = categoryButton.dataset.category;
        const input = $('[data-search-form] input');
        if (input) input.value = '';
        history.replaceState(null, '', 'catalog.html');
        renderCatalog('');
        setActiveCategory(id);
        requestAnimationFrame(() => {
            const section = document.getElementById('cat-' + id);
            if (section) section.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
        return;
    }
    if (event.target.closest('#showAllBtn')) {
        const input = $('[data-search-form] input');
        if (input) input.value = '';
        history.replaceState(null, '', 'catalog.html');
        renderCatalog('');
        setActiveCategory(null);
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
    }
    const favButton = event.target.closest('[data-fav]');
    if (favButton) {
        await handleFavoriteClick(favButton.dataset.fav);
        return;
    }
    const cartButton = event.target.closest('[data-cart]');
    if (cartButton) {
        await handleCartClick(cartButton.dataset.cart);
        return;
    }
    if (event.target.closest('#logoutBtn')) {
        logout();
        return;
    }
    const retry = event.target.closest('[data-retry-account]');
    if (retry) {
        accountError = '';
        renderAccount();
        try {
            await loadAccount(true);
        } catch (error) {
            accountError = error.message;
        }
        renderAccount();
        return;
    }
    const tab = event.target.closest('[data-tab]');
    if (tab) {
        currentTab = tab.dataset.tab;
        setAccountNotice('');
        updateAccountTabs();
        return;
    }
    const qtyButton = event.target.closest('[data-qty]');
    if (qtyButton) {
        const id = qtyButton.closest('.item-row').dataset.id;
        await changeCartQuantity(id, Number(qtyButton.dataset.qty));
        return;
    }
    const removeCart = event.target.closest('[data-remove-cart]');
    if (removeCart) {
        await removeFromCart(removeCart.closest('.item-row').dataset.id);
        return;
    }
    const removeFav = event.target.closest('[data-remove-fav]');
    if (removeFav) {
        await removeFromFavorites(removeFav.closest('.item-row').dataset.id);
        return;
    }
    const favToCart = event.target.closest('[data-fav-to-cart]');
    if (favToCart) {
        await addFavoriteToCart(favToCart.closest('.item-row').dataset.id);
        return;
    }
    if (event.target.closest('#checkoutBtn')) {
        await checkout();
        return;
    }
    const ratingButton = event.target.closest('[data-rating]');
    if (ratingButton) {
        selectedRating = Number(ratingButton.dataset.rating);
        $$('.rating button').forEach((button) => button.classList.toggle('selected', Number(button.dataset.rating) <= selectedRating));
    }
});
document.addEventListener('submit', async (event) => {
    const form = event.target;
    if (form.matches('[data-search-form]')) {
        event.preventDefault();
        const query = form.querySelector('input').value.trim();
        if (page === 'catalog') {
            renderCatalog(query);
            history.replaceState(null, '', query ? 'catalog.html?q=' + encodeURIComponent(query) : 'catalog.html');
        } else {
            location.href = query ? 'catalog.html?q=' + encodeURIComponent(query) : 'catalog.html';
        }
        return;
    }
    if (form.id === 'authForm') {
        event.preventDefault();
        await submitAuth();
        return;
    }
    if (form.id === 'reviewForm') {
        event.preventDefault();
        await submitReview(form);
    }
});
document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeAuthModal(true);
});

//запуск страницы
document.addEventListener('DOMContentLoaded', async () => {
    renderAuthSlot();
    if (page === 'catalog') initCatalog();
    if (page === 'product') {
        if (hasCredentials()) {
            try {
                await loadAccount();
            } catch (error) {
            }
        }
        renderProduct();
    }
    if (page === 'account') {
        if (hasCredentials()) {
            renderAccount();
            try {
                await loadAccount(true);
            } catch (error) {
                accountError = error.message;
            }
        }
        renderAccount();
    }
    if ((page === 'home' || page === 'catalog') && hasCredentials()) {
        loadAccount().catch(() => {}).finally(() => renderAuthSlot());
    }
});
