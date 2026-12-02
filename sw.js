// Service Worker — Taraneem Pro
// استراتيجية: الشبكة أولاً (مع مهلة) ثم الكاش، مع تخزين مسبق لملفات التطبيق والمكتبات الخارجية للعمل بدون إنترنت.
const CACHE_NAME = 'taraneem-pro-cache-v5';

const APP_SHELL = [
    './',
    './index.html',
    './manifest.json',
    './icon-192.png',
    './icon-512.png'
];

// مكتبات خارجية (نفس الروابط المستخدمة في index.html بالضبط)
const CDN_LIBS = [
    'https://unpkg.com/lucide@1.85.0/dist/umd/lucide.min.js',
    'https://cdnjs.cloudflare.com/ajax/libs/html2pdf.js/0.10.1/html2pdf.bundle.min.js',
    'https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js',
    'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js',
    'https://cdn.jsdelivr.net/npm/sortablejs@1.15.0/Sortable.min.js',
    'https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.js',
    'https://www.gstatic.com/firebasejs/11.6.1/firebase-app.js',
    'https://www.gstatic.com/firebasejs/11.6.1/firebase-auth.js',
    'https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js'
];

const NETWORK_TIMEOUT_MS = 5000;

self.addEventListener('install', event => {
    event.waitUntil(
        caches.open(CACHE_NAME).then(cache => {
            const shell = APP_SHELL.map(url =>
                cache.add(url).catch(err => console.log('Failed to cache', url, err)));
            const libs = CDN_LIBS.map(url =>
                cache.add(new Request(url, { mode: 'cors', credentials: 'omit' }))
                    .catch(err => console.log('Failed to cache lib', url, err)));
            return Promise.all([...shell, ...libs]);
        })
    );
    self.skipWaiting();
});

self.addEventListener('activate', event => {
    event.waitUntil(
        caches.keys()
            .then(names => Promise.all(names.filter(n => n !== CACHE_NAME).map(n => caches.delete(n))))
            .then(() => self.clients.claim())
    );
});

function fetchWithTimeout(request, ms) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('network-timeout')), ms);
        fetch(request).then(
            res => { clearTimeout(timer); resolve(res); },
            err => { clearTimeout(timer); reject(err); }
        );
    });
}

self.addEventListener('fetch', event => {
    const req = event.request;
    const url = new URL(req.url);

    // نتجاهل أي حاجة مش GET وطلبات Firebase/Firestore/Auth (ليها كاش وإدارة خاصة بيها)
    if (req.method !== 'GET') return;
    if (!/^https?:$/.test(url.protocol)) return;
    if (url.hostname.endsWith('googleapis.com') || url.hostname.endsWith('firebaseio.com')) return;

    event.respondWith((async () => {
        const cache = await caches.open(CACHE_NAME);
        try {
            // مهلة قصيرة للصفحات عشان الشبكة البطيئة ماتعلّقش التطبيق
            // الصفحات: نتخطى كاش المتصفح (no-cache) عشان أي تعديل يظهر فوراً بدل النسخة القديمة
            const res = req.mode === 'navigate'
                ? await fetchWithTimeout(new Request(req.url, { cache: 'no-cache', credentials: 'same-origin', redirect: 'follow' }), NETWORK_TIMEOUT_MS)
                : (url.origin === self.location.origin ? await fetch(new Request(req, { cache: 'no-cache' })) : await fetch(req));
            if (res && res.status === 200 && (res.type === 'basic' || res.type === 'cors')) {
                const copy = res.clone();
                event.waitUntil(cache.put(req, copy).catch(() => { }));
            }
            return res;
        } catch (err) {
            // أوفلاين أو شبكة بطيئة: نرجع من الكاش (ونتجاهل ?share=... في الرابط)
            const cached = await cache.match(req, { ignoreSearch: req.mode === 'navigate' });
            if (cached) return cached;
            if (req.mode === 'navigate') {
                const shell = await cache.match('./index.html') || await cache.match('./');
                if (shell) return shell;
                return new Response(
                    '<h1 style="text-align:center;margin-top:40vh;font-family:sans-serif">أنت غير متصل بالإنترنت</h1>',
                    { headers: { 'Content-Type': 'text/html; charset=utf-8' } }
                );
            }
            return Response.error();
        }
    })());
});
