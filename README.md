# METRIC | متریک — World City Comparison

بسته آماده دیپلوی با بک‌اند Node.js + SQLite + پنل مدیریت.

## اجرا محلی

```bash
cp .env.example .env
# مقادیر ADMIN_USERNAME, ADMIN_PASSWORD, JWT_SECRET را عوض کنید
npm install
npm start
```

- سایت: http://localhost:3000  
- پنل: http://localhost:3000/admin  

## متغیرهای محیطی

| متغیر | توضیح |
|--------|--------|
| `ADMIN_USERNAME` | نام کاربری پنل |
| `ADMIN_PASSWORD` | رمز قوی |
| `JWT_SECRET` | حداقل ۳۲ کاراکتر تصادفی |
| `DB_PATH` | مسیر فایل SQLite (روی دیسک پایدار) |
| `SITE_URL` | دامنه HTTPS واقعی |
| `OPENAI_API_KEY` | اختیاری برای دکمه AI |

## دیپلوی (لیارا / VPS)

1. Node 20+
2. دیسک پایدار برای `DB_PATH`
3. Start command: `npm start`
4. envها را در پنل هاست ست کنید

**Render Free** برای این پروژه مناسب نیست (بدون persistent disk).

## API

- `POST /api/event` — آمار opt-in
- `POST /api/feedback` — پیام کاربر
- `GET /api/data/ai-note` — یادداشت AI
- `POST /api/admin/login`
- `GET /api/admin/stats?days=30`
- `PATCH /api/admin/feedback/:id`
- `POST /api/admin/ai-refresh`

## قبل از انتشار

- دامنه را در `public/index.html` و `sitemap.xml` و `robots.txt` جایگزین کنید
- رمز پیش‌فرض را عوض کنید
- پشتیبان از SQLite بگیرید
