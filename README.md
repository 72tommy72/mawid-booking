> **Started July 2025 as an API-only project** ([BookingSystem](https://github.com/72tommy72/BookingSystem)), rebuilt as a full stack app in December 2026: the same API carried forward, with the React client, Arabic support and the admin surface.

# Booking App: الباك والفرونت في فولدر واحد

```
booking-app/
  backend/    الـ API (Express + Prisma + PostgreSQL) زي ما هو من غير تعديل
  frontend/   واجهة React متوصّلة بالـ API
  scripts/    تشغيل الاتنين مع بعض
```

## المطلوب

- Node.js 22 أو أحدث
- Docker Desktop (لقاعدة البيانات)، أو PostgreSQL متسطّب عندك على البورت 5502

## التلاتة أوامر

افتح terminal في فولدر `booking-app`:

| الأمر | بيعمل إيه |
| --- | --- |
| `npm run setup` | بيسطّب الباك والفرونت، بيعمل `backend/.env` و`frontend/.env` من الأمثلة، بيشغّل قاعدة البيانات بالـ Docker، بيطبّق المايجريشن (`prisma migrate deploy`)، وبيحمّل البيانات التجريبية. بيتنفذ تاني عادي. |
| `npm run dev` | بيشغّل الـ API والـ worker والفرونت مع بعض. Ctrl+C واحدة بتقفل الكل. |
| `npm run reset` | بيمسح الـ schema كلها ويعيد بناءها من الأول بالمايجريشن، وبعدها البيانات التجريبية. |

البورتات: الفرونت **5202**، الـ API **3102**، PostgreSQL **5502**. كلها بعيدة عن 5432 وعن باقي المشاريع.

حسابات التجربة، كلمة السر `Password123`: `admin@booking.local`، `dr.salma@booking.local`، `barber.omar@booking.local`، `customer1@booking.local`، `customer2@booking.local`.

- لو بتستخدم PostgreSQL من غير Docker: شغّله على 5502، وظبّط `DATABASE_URL` في `backend/.env`، وبعدها `npm run setup` هيكمل من المايجريشن.

## الصور (مرة واحدة)

بيانات الباك التجريبية مفيهاش صور. وأنت مشغّل `npm run dev`، افتح terminal تاني في `booking-app` وشغّل واحد من دول:

```bash
npm run photos           # لو الحسابات التجريبية لسه من غير صور
npm run photos:replace   # لو كنت رفعت الصور القديمة وعاوز صور تصميم الكمبيوتر مكانها
```

تفاصيل الأمر ده، وتفاصيل نقل التصميم، في `frontend/README.md`.

## بعد كده كل مرة

```bash
npm run dev
```

| الحاجة | العنوان |
| --- | --- |
| الموقع | http://localhost:5202 |
| الـ API | http://localhost:3102/api/v1 |
| توثيق الـ API | http://localhost:3102/api-docs |

الإيقاف بـ `Ctrl+C`.

## حسابات تجريبية (كلمة السر `Password123`)

| الإيميل | الدور |
| --- | --- |
| `customer1@booking.local` | عميلة |
| `barber.omar@booking.local` | مقدّم خدمة معاه فريق |
| `dr.salma@booking.local` | مقدّمة خدمة |
| `admin@booking.local` | أدمن |

روابط تفعيل الإيميل بتظهر في الـ terminal على سطور `[worker]` أو `[api]`.

الـ seed بيعمل كمان ٦ مقدّمى خدمة و٨ عملاء و٣ أشهر حجوزات (حوالي ٣٢٠ حجز) وتقييمات مكتوبة، عشان كل الشاشات تفتح على بيانات حقيقية:

| الإيميل | الدور |
| --- | --- |
| `dr.yasmine@booking.local` | أسنان |
| `nour.beauty@booking.local` | تجميل |
| `hany.fitness@booking.local` | لياقة |
| `mostafa.photo@booking.local` | تصوير |
| `dr.tarek@booking.local` | عيادة جلدية |
| `customer3@booking.local` … `customer8@booking.local` | عملاء |

## العربى والإنجليزى

الموقع بيتكلم اللغتين، والبيانات نفسها مكتوبة بالعربي والإنجليزي (اسم الخدمة، الوصف، اسم المكان، العنوان، أسماء الفريق، وأسماء الحسابات) مش مترجمة بكود في الواجهة. لو مقدّم الخدمة مكتبش اسم عربي، الواجهة العربية بتعرض الاسم الإنجليزي بدل ما تسيب خانة فاضية.

البحث بيشتغل بالعربي والإنجليزي، وبيتجاهل الفروق في الكتابة: الألف بالهمزة أو من غيرها، التاء المربوطة والهاء، الياء والألف المقصورة، التشكيل والتطويل، والأرقام العربية. يعني `اسنان` و`أسنان` و`عياده` و`عيادة` كلهم بيلاقوا نفس النتايج، و`haircut` لسه شغال.

كل الصور محلية في `frontend/public/images`، وهي مجانية من Pexels والترخيص والأصول في `frontend/public/images/CREDITS.md`.

تفاصيل أكتر في `backend/README.md` و `frontend/README.md`.

## The demo deployment

Live: the web app at https://mawid-web-phi.vercel.app and the API at
https://mawid-api-phi.vercel.app, on a free Neon Postgres in Frankfurt.

Sign in with one of the three buttons on the sign-in screen:

| Role | Email | Password |
| --- | --- | --- |
| Customer | customer1@booking.local | Password123 |
| Provider | dr.salma@booking.local | Password123 |
| Admin | admin@booking.local | Password123 |

The data behind them is the seed: seven providers, sixteen services and about
three months of bookings and reviews. It is sample data, not real customers.

Online payment is off on the demo (`PAYMENTS_PROVIDER=none`), so a booking is
confirmed without a payment step. Uploaded pictures are not kept: the host's
disk is not persistent, which is why the seed's own pictures ship in the repo.
