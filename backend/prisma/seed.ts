/**
 * Development seed. Idempotent: safe to run repeatedly.
 * Needed because only admins can promote providers.
 */
import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { PrismaPg } from '@prisma/adapter-pg';
import { Locale, PrismaClient, Role, Weekday } from '../src/generated/prisma/client';

const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL as string, options: '-c TimeZone=UTC' }),
});
const PASSWORD = 'Password123';
const TZ = 'Africa/Cairo';

async function upsertUser(email: string, name: string, nameAr: string, role: Role, locale: Locale = Locale.en) {
    return prisma.user.upsert({
        where: { email },
        // the Arabic name is filled in on a database seeded before it existed
        update: { nameAr },
        create: {
            email,
            name,
            nameAr,
            role,
            locale,
            timezone: TZ,
            emailVerifiedAt: new Date(),
            passwordHash: await bcrypt.hash(PASSWORD, 10),
        },
    });
}

const WORKDAYS = [Weekday.SUNDAY, Weekday.MONDAY, Weekday.TUESDAY, Weekday.WEDNESDAY, Weekday.THURSDAY];

const CATEGORIES = [
    { slug: 'clinics', nameEn: 'Clinics', nameAr: 'عيادات', icon: 'stethoscope', sortOrder: 10 },
    { slug: 'dental', nameEn: 'Dental', nameAr: 'أسنان', icon: 'tooth', sortOrder: 20 },
    { slug: 'barber', nameEn: 'Barbers', nameAr: 'حلاقين', icon: 'scissors', sortOrder: 30 },
    { slug: 'beauty', nameEn: 'Beauty & salons', nameAr: 'تجميل وصالونات', icon: 'sparkles', sortOrder: 40 },
    { slug: 'fitness', nameEn: 'Fitness', nameAr: 'لياقة', icon: 'dumbbell', sortOrder: 50 },
    { slug: 'photography', nameEn: 'Photography', nameAr: 'تصوير', icon: 'camera', sortOrder: 60 },
];

async function main() {
    for (const c of CATEGORIES) await prisma.category.upsert({ where: { slug: c.slug }, update: {}, create: c });
    const categoryId = async (slug: string) =>
        (await prisma.category.findUniqueOrThrow({ where: { slug }, select: { id: true } })).id;

    await upsertUser('admin@booking.local', 'Admin', 'مسؤول النظام', Role.ADMIN);
    const salma = await upsertUser('dr.salma@booking.local', 'Dr. Salma Hassan', 'د. سلمى حسن', Role.PROVIDER);
    const omar = await upsertUser('barber.omar@booking.local', 'Omar the Barber', 'عمر الحلاق', Role.PROVIDER);
    await upsertUser('customer1@booking.local', 'Mona Adel', 'منى عادل', Role.CUSTOMER, Locale.ar); // Arabic emails and notices
    const karim = await upsertUser('customer2@booking.local', 'Karim Nabil', 'كريم نبيل', Role.CUSTOMER);

    // the rest of the demo cast: four more providers and six more customers
    const yasmine = await upsertUser('dr.yasmine@booking.local', 'Dr. Yasmine Fathy', 'د. ياسمين فتحي', Role.PROVIDER);
    const nour = await upsertUser('nour.beauty@booking.local', 'Nourhan Samir', 'نورهان سمير', Role.PROVIDER);
    const hany = await upsertUser('hany.fitness@booking.local', 'Hany Ibrahim', 'هاني إبراهيم', Role.PROVIDER);
    const mostafa = await upsertUser('mostafa.photo@booking.local', 'Mostafa Kamel', 'مصطفى كامل', Role.PROVIDER);
    const tarek = await upsertUser('dr.tarek@booking.local', 'Dr. Tarek Shawky', 'د. طارق شوقي', Role.PROVIDER);
    await upsertUser('customer3@booking.local', 'Yasmin Adel', 'ياسمين عادل', Role.CUSTOMER, Locale.ar);
    await upsertUser('customer4@booking.local', 'Ahmed Shawky', 'أحمد شوقي', Role.CUSTOMER);
    await upsertUser('customer5@booking.local', 'Dalia Mansour', 'داليا منصور', Role.CUSTOMER, Locale.ar);
    await upsertUser('customer6@booking.local', 'Mostafa Zaki', 'مصطفى زكي', Role.CUSTOMER);
    await upsertUser('customer7@booking.local', 'Salma Nabil', 'سلمى نبيل', Role.CUSTOMER, Locale.ar);
    await upsertUser('customer8@booking.local', 'Omar Farouk', 'عمر فاروق', Role.CUSTOMER);

    const catalog = [
        {
            provider: salma,
            category: 'clinics',
            profile: {
                businessName: 'Dr. Salma Dental Clinic',
                businessNameAr: 'عيادة د. سلمى للأسنان',
                bio: 'General and cosmetic dentistry. Evening appointments on weekdays.',
                bioAr: 'أسنان عامة وتجميل. مواعيد مسائية أيام الأسبوع.',
                city: 'Cairo',
                cityAr: 'القاهرة',
                area: 'Heliopolis',
                areaAr: 'مصر الجديدة',
                addressLine: '14 El-Merghany St, 2nd floor',
                addressLineAr: '14 شارع المرغني، الدور الثاني',
                latitude: 30.0911,
                longitude: 31.3225,
                contactPhone: '+20 2 2415 0000',
            },
            // 09:00–13:00 and 14:00–18:00 (lunch break)
            hours: WORKDAYS.flatMap((weekday) => [
                { weekday, startMinute: 9 * 60, endMinute: 13 * 60 },
                { weekday, startMinute: 14 * 60, endMinute: 18 * 60 },
            ]),
            services: [
                {
                    name: 'General consultation',
                    nameAr: 'كشف عام',
                    durationMin: 30,
                    bufferMin: 10,
                    price: 400,
                    autoConfirm: false,
                    cancellationCutoffHours: 24,
                },
                {
                    name: 'Follow-up visit',
                    nameAr: 'زيارة متابعة',
                    durationMin: 15,
                    bufferMin: 5,
                    price: 200,
                    autoConfirm: true,
                    cancellationCutoffHours: 12,
                },
            ],
        },
        {
            provider: omar,
            category: 'barber',
            profile: {
                businessName: "Omar's Barbershop",
                businessNameAr: 'صالون عمر للحلاقة',
                bio: 'Classic cuts, beard trims and grooming packages.',
                bioAr: 'قصات كلاسيك، تهذيب دقن، وباكدجات عناية.',
                city: 'Cairo',
                cityAr: 'القاهرة',
                area: 'Maadi',
                areaAr: 'المعادي',
                addressLine: '9 Road 233, Degla',
                addressLineAr: '9 شارع 233، دجلة',
                latitude: 29.9602,
                longitude: 31.2569,
                contactPhone: '+20 100 000 0000',
            },
            hours: [...WORKDAYS, Weekday.SATURDAY].map((weekday) => ({
                weekday,
                startMinute: 11 * 60,
                endMinute: 21 * 60,
            })),
            services: [
                {
                    name: 'Haircut',
                    nameAr: 'قص شعر',
                    durationMin: 30,
                    bufferMin: 0,
                    price: 150,
                    autoConfirm: true,
                    cancellationCutoffHours: 2,
                },
                {
                    name: 'Haircut + beard',
                    nameAr: 'قص شعر ودقن',
                    durationMin: 45,
                    bufferMin: 5,
                    price: 220,
                    autoConfirm: true,
                    cancellationCutoffHours: 2,
                },
                {
                    // paid when booking (PAYMENTS_PROVIDER=fake or stripe)
                    name: 'Groom package',
                    nameAr: 'باكدج عريس',
                    durationMin: 120,
                    bufferMin: 15,
                    price: 1500,
                    autoConfirm: true,
                    cancellationCutoffHours: 48,
                    requiresPrepayment: true,
                },
            ],
        },
        {
            provider: yasmine,
            category: 'dental',
            profile: {
                businessName: 'Dr. Yasmine Fathy Dental',
                businessNameAr: 'عيادة د. ياسمين للأسنان',
                bio: 'Family dentistry and cosmetic work. Saturday to Thursday.',
                bioAr: 'أسنان للعيلة وتجميل. من السبت للخميس.',
                city: 'Cairo',
                cityAr: 'القاهرة',
                area: 'Maadi',
                areaAr: 'المعادي',
                addressLine: '21 Road 9, Degla',
                addressLineAr: '21 شارع 9، دجلة',
                latitude: 29.9585,
                longitude: 31.2585,
                contactPhone: '+20 2 2524 1180',
            },
            hours: WORKDAYS.flatMap((weekday) => [{ weekday, startMinute: 10 * 60, endMinute: 19 * 60 }]),
            services: [
                {
                    name: 'Dental cleaning',
                    nameAr: 'تنظيف أسنان',
                    durationMin: 30,
                    bufferMin: 10,
                    price: 500,
                    autoConfirm: true,
                    cancellationCutoffHours: 12,
                },
                {
                    name: 'Teeth whitening',
                    nameAr: 'تبييض أسنان',
                    durationMin: 45,
                    bufferMin: 15,
                    price: 2500,
                    autoConfirm: false,
                    cancellationCutoffHours: 24,
                },
            ],
        },
        {
            provider: nour,
            category: 'beauty',
            profile: {
                businessName: 'Nour Beauty Studio',
                businessNameAr: 'استوديو نور للتجميل',
                bio: 'Hair, nails and bridal make-up in Zamalek.',
                bioAr: 'شعر وأظافر ومكياج عرايس في الزمالك.',
                city: 'Cairo',
                cityAr: 'القاهرة',
                area: 'Zamalek',
                areaAr: 'الزمالك',
                addressLine: '5 Brazil St, 1st floor',
                addressLineAr: '5 شارع البرازيل، الدور الأول',
                latitude: 30.0625,
                longitude: 31.2197,
                contactPhone: '+20 2 2735 4420',
            },
            hours: [...WORKDAYS, Weekday.SATURDAY].map((weekday) => ({
                weekday,
                startMinute: 10 * 60,
                endMinute: 20 * 60,
            })),
            services: [
                {
                    name: 'Blow-dry',
                    nameAr: 'سيشوار',
                    durationMin: 45,
                    bufferMin: 10,
                    price: 350,
                    autoConfirm: true,
                    cancellationCutoffHours: 4,
                },
                {
                    name: 'Manicure',
                    nameAr: 'مانيكير',
                    durationMin: 30,
                    bufferMin: 5,
                    price: 250,
                    autoConfirm: true,
                    cancellationCutoffHours: 4,
                },
                {
                    name: 'Bridal make-up',
                    nameAr: 'مكياج عرايس',
                    durationMin: 120,
                    bufferMin: 30,
                    price: 3000,
                    autoConfirm: false,
                    cancellationCutoffHours: 72,
                },
            ],
        },
        {
            provider: hany,
            category: 'fitness',
            profile: {
                businessName: 'Hany Fitness',
                businessNameAr: 'هاني فيتنس',
                bio: 'One-to-one training and assessment, Nasr City.',
                bioAr: 'تدريب فردي وتقييم لياقة في مدينة نصر.',
                city: 'Cairo',
                cityAr: 'القاهرة',
                area: 'Nasr City',
                areaAr: 'مدينة نصر',
                addressLine: '7 Abbas El-Akkad St',
                addressLineAr: '7 شارع عباس العقاد',
                latitude: 30.0588,
                longitude: 31.3402,
                contactPhone: '+20 100 112 3344',
            },
            hours: WORKDAYS.flatMap((weekday) => [
                { weekday, startMinute: 7 * 60, endMinute: 12 * 60 },
                { weekday, startMinute: 16 * 60, endMinute: 21 * 60 },
            ]),
            services: [
                {
                    name: 'Personal training session',
                    nameAr: 'جلسة تدريب شخصي',
                    durationMin: 45,
                    bufferMin: 10,
                    price: 400,
                    autoConfirm: true,
                    cancellationCutoffHours: 6,
                },
                {
                    name: 'Fitness assessment',
                    nameAr: 'تقييم لياقة',
                    durationMin: 30,
                    bufferMin: 5,
                    price: 250,
                    autoConfirm: true,
                    cancellationCutoffHours: 6,
                },
            ],
        },
        {
            provider: mostafa,
            category: 'photography',
            profile: {
                businessName: 'Cairo Lens Studio',
                businessNameAr: 'ستوديو كايرو لينس',
                bio: 'Portraits, products and events. Studio in Downtown Cairo.',
                bioAr: 'بورتريه ومنتجات وتغطية مناسبات. ستوديو في وسط البلد.',
                city: 'Cairo',
                cityAr: 'القاهرة',
                area: 'Downtown',
                areaAr: 'وسط البلد',
                addressLine: '12 Sherif St, 3rd floor',
                addressLineAr: '12 شارع شريف، الدور التالت',
                latitude: 30.0495,
                longitude: 31.2425,
                contactPhone: '+20 111 556 7788',
            },
            hours: [...WORKDAYS, Weekday.SATURDAY].map((weekday) => ({
                weekday,
                startMinute: 11 * 60,
                endMinute: 20 * 60,
            })),
            services: [
                {
                    name: 'Portrait session',
                    nameAr: 'جلسة تصوير بورتريه',
                    durationMin: 45,
                    bufferMin: 15,
                    price: 900,
                    autoConfirm: false,
                    cancellationCutoffHours: 24,
                },
                {
                    name: 'Product shoot',
                    nameAr: 'تصوير منتجات',
                    durationMin: 90,
                    bufferMin: 30,
                    price: 1800,
                    autoConfirm: false,
                    cancellationCutoffHours: 48,
                },
            ],
        },
        {
            provider: tarek,
            category: 'clinics',
            profile: {
                businessName: 'Dr. Tarek Shawky Clinic',
                businessNameAr: 'عيادة د. طارق شوقي',
                bio: 'Dermatology and skin care, Mohandessin.',
                bioAr: 'جلدية والعناية بالبشرة في المهندسين.',
                city: 'Giza',
                cityAr: 'الجيزة',
                area: 'Mohandessin',
                areaAr: 'المهندسين',
                addressLine: '30 Gameat El-Dowal El-Arabeya St',
                addressLineAr: '30 شارع جامعة الدول العربية',
                latitude: 30.0561,
                longitude: 31.2001,
                contactPhone: '+20 2 3749 6611',
            },
            hours: WORKDAYS.flatMap((weekday) => [{ weekday, startMinute: 12 * 60, endMinute: 20 * 60 }]),
            services: [
                {
                    name: 'Dermatology consultation',
                    nameAr: 'كشف جلدية',
                    durationMin: 30,
                    bufferMin: 10,
                    price: 500,
                    autoConfirm: false,
                    cancellationCutoffHours: 24,
                },
                {
                    name: 'Skin follow-up',
                    nameAr: 'متابعة بشرة',
                    durationMin: 15,
                    bufferMin: 5,
                    price: 250,
                    autoConfirm: true,
                    cancellationCutoffHours: 12,
                },
            ],
        },
    ];

    for (const { provider, profile, hours, services, category } of catalog) {
        // demo profile, unless the provider already placed their own map pin
        await prisma.providerProfile.upsert({
            where: { userId: provider.id },
            update: {},
            create: { ...profile, userId: provider.id },
        });
        await prisma.providerProfile.updateMany({ where: { userId: provider.id, latitude: null }, data: profile });
        // the Arabic business details, on a profile created before they existed (the map pin is kept)
        const { businessNameAr, bioAr, cityAr, areaAr, addressLineAr } = profile;
        await prisma.providerProfile.updateMany({
            where: { userId: provider.id, businessNameAr: null },
            data: { businessNameAr, bioAr, cityAr, areaAr, addressLineAr },
        });
        const cid = await categoryId(category);
        if ((await prisma.service.count({ where: { providerId: provider.id } })) === 0) {
            await prisma.service.createMany({
                data: services.map((s) => ({ ...s, providerId: provider.id, categoryId: cid })),
            });
        }
        // the Arabic service names, on services created before they existed
        for (const s of services) {
            await prisma.service.updateMany({
                where: { providerId: provider.id, name: s.name, nameAr: null },
                data: { nameAr: s.nameAr },
            });
        }
        // databases seeded before categories existed
        await prisma.service.updateMany({
            where: { providerId: provider.id, categoryId: null },
            data: { categoryId: cid },
        });
        if ((await prisma.workingHours.count({ where: { providerId: provider.id } })) === 0) {
            await prisma.workingHours.createMany({ data: hours.map((h) => ({ ...h, providerId: provider.id })) });
        }
    }
    // Omar's Barbershop works as a team: two barbers share the haircuts
    if ((await prisma.staffMember.count({ where: { providerId: omar.id } })) === 0) {
        const cuts = await prisma.service.findMany({
            where: { providerId: omar.id, name: { in: ['Haircut', 'Haircut + beard'] } },
            select: { id: true },
        });
        const barbers = [
            {
                name: 'Omar',
                nameAr: 'عمر',
                title: 'Owner, senior barber',
                titleAr: 'صاحب الصالون، حلاق أول',
                days: [...WORKDAYS, Weekday.SATURDAY],
                start: 11,
                end: 17,
            },
            { name: 'Youssef', nameAr: 'يوسف', title: 'Barber', titleAr: 'حلاق', days: [...WORKDAYS], start: 15, end: 21 },
        ];
        for (const b of barbers) {
            await prisma.staffMember.create({
                data: {
                    providerId: omar.id,
                    name: b.name,
                    nameAr: b.nameAr,
                    title: b.title,
                    titleAr: b.titleAr,
                    services: { create: cuts.map((c) => ({ serviceId: c.id })) },
                    workingHours: {
                        create: b.days.map((weekday) => ({
                            weekday,
                            startMinute: b.start * 60,
                            endMinute: b.end * 60,
                        })),
                    },
                },
            });
        }
    }
    // the Arabic names of the barbers, on staff created before they existed
    for (const b of [
        { name: 'Omar', nameAr: 'عمر', titleAr: 'صاحب الصالون، حلاق أول' },
        { name: 'Youssef', nameAr: 'يوسف', titleAr: 'حلاق' },
    ]) {
        await prisma.staffMember.updateMany({
            where: { providerId: omar.id, name: b.name, nameAr: null },
            data: { nameAr: b.nameAr, titleAr: b.titleAr },
        });
    }
    // a promo code customers can try at checkout
    await prisma.coupon.upsert({
        where: { providerId_code: { providerId: omar.id, code: 'WELCOME10' } },
        update: {},
        create: { providerId: omar.id, code: 'WELCOME10', percentOff: 10, maxPerCustomer: 1 },
    });
    // one application waiting in the admin review queue
    if ((await prisma.providerApplication.count({ where: { userId: karim.id } })) === 0) {
        await prisma.providerApplication.create({
            data: {
                userId: karim.id,
                businessName: 'Karim Fitness Studio',
                message: 'Certified personal trainer, 1:1 sessions in Maadi.',
                timezone: TZ,
            },
        });
    }
    await demoHistory();
    console.log(`Seed complete. All seeded accounts use the password "${PASSWORD}".`);
}

/**
 * Three months of history so every screen opens with something real in it: bookings on a
 * one-a-day-per-provider grid (so nothing overlaps, for a provider or for a customer), the
 * events behind them, and reviews written on the appointments that were completed.
 * Runs only on a database that has no bookings yet.
 */
async function demoHistory() {
    if ((await prisma.booking.count()) > 0) return;

    // one booking per provider per working day, from 60 days ago to 30 days ahead
    await prisma.$executeRawUnsafe(`
        WITH p AS (SELECT id, row_number() OVER (ORDER BY name) - 1 AS i
                   FROM "User" WHERE role = 'PROVIDER' AND email LIKE '%@booking.local'),
             c AS (SELECT id, row_number() OVER (ORDER BY email) - 1 AS j
                   FROM "User" WHERE role = 'CUSTOMER' AND email LIKE '%@booking.local'),
             d AS (SELECT g AS day FROM generate_series(-60, 30) g),
             s AS (SELECT DISTINCT ON ("providerId") id, "providerId", price, "durationMin", "bufferMin"
                   FROM "Service" WHERE "durationMin" <= 45
                   ORDER BY "providerId", price),
             slots AS (
                 SELECT p.id AS provider_id, p.i, d.day,
                        (date_trunc('day', now() AT TIME ZONE 'Africa/Cairo')
                          + (d.day || ' days')::interval
                          + (9 + ((d.day + p.i * 3 + 60) % 9)) * interval '1 hour')
                          AT TIME ZONE 'Africa/Cairo' AS start_at
                 FROM p CROSS JOIN d
                 WHERE (d.day + p.i) % 2 = 0)
        INSERT INTO "Booking"(id, "customerId", "providerId", "serviceId", "startAt", "endAt", "blockedUntil",
                              status, "priceAmount", currency, "confirmedAt", "completedAt", "cancelledAt",
                              "createdAt", "updatedAt")
        SELECT gen_random_uuid()::text,
               (SELECT id FROM c WHERE c.j = ((sl.day + 60) + sl.i) % 8),
               sl.provider_id, s.id, sl.start_at,
               sl.start_at + (s."durationMin" || ' minutes')::interval,
               sl.start_at + ((s."durationMin" + s."bufferMin") || ' minutes')::interval,
               (CASE
                    WHEN sl.start_at < now() - interval '1 day' THEN
                        (CASE WHEN abs(hashtext(sl.provider_id || sl.day::text)) % 100 < 84 THEN 'COMPLETED'
                              WHEN abs(hashtext(sl.provider_id || sl.day::text)) % 100 < 93 THEN 'CANCELLED'
                              ELSE 'NO_SHOW' END)
                    ELSE
                        (CASE WHEN abs(hashtext(sl.provider_id || sl.day::text)) % 100 < 70 THEN 'CONFIRMED'
                              ELSE 'PENDING' END)
                END)::"BookingStatus",
               s.price, 'EGP',
               CASE WHEN sl.start_at < now() THEN sl.start_at - interval '2 days' END,
               CASE WHEN sl.start_at < now() - interval '1 day'
                     AND abs(hashtext(sl.provider_id || sl.day::text)) % 100 < 84
                    THEN sl.start_at + (s."durationMin" || ' minutes')::interval END,
               CASE WHEN sl.start_at < now() - interval '1 day'
                     AND abs(hashtext(sl.provider_id || sl.day::text)) % 100 >= 84
                    THEN sl.start_at - interval '1 day' END,
               sl.start_at - interval '3 days', now()
        FROM slots sl
        JOIN s ON s."providerId" = sl.provider_id
    `);

    await prisma.$executeRawUnsafe(`
        INSERT INTO "BookingEvent"(id, "bookingId", type, "fromStatus", "toStatus", "actorId", "createdAt")
        SELECT gen_random_uuid()::text, b.id, 'CREATED', NULL, 'PENDING', b."customerId", b."createdAt"
        FROM "Booking" b
    `);
    await prisma.$executeRawUnsafe(`
        INSERT INTO "BookingEvent"(id, "bookingId", type, "fromStatus", "toStatus", "actorId", "createdAt")
        SELECT gen_random_uuid()::text, b.id, 'CONFIRMED', 'PENDING', 'CONFIRMED', b."providerId", b."confirmedAt"
        FROM "Booking" b WHERE b."confirmedAt" IS NOT NULL
    `);
    await prisma.$executeRawUnsafe(`
        INSERT INTO "BookingEvent"(id, "bookingId", type, "fromStatus", "toStatus", "actorId", "createdAt")
        SELECT gen_random_uuid()::text, b.id,
               (CASE b.status WHEN 'COMPLETED' THEN 'COMPLETED' ELSE 'CANCELLED' END)::"BookingEventType",
               'CONFIRMED', b.status, b."providerId",
               COALESCE(b."completedAt", b."cancelledAt")
        FROM "Booking" b WHERE b.status IN ('COMPLETED', 'CANCELLED', 'NO_SHOW')
    `);

    // reviews on completed appointments, in the customer's own words
    await prisma.$executeRawUnsafe(`
        INSERT INTO "Review"(id, "bookingId", "userId", "serviceId", rating, comment, "createdAt", "updatedAt")
        SELECT gen_random_uuid()::text, b.id, b."customerId", b."serviceId",
               3 + (abs(hashtext(b.id)) % 3),
               (ARRAY[
                   'Great service, on time and very professional.',
                   'Very clean place and friendly staff. I will come back.',
                   'Exactly as described. Booking took a minute and the reminder came on time.',
                   'Good experience overall, though I waited a few minutes past my slot.',
                   'ممتاز، المواعيد دقيقة والتعامل محترم جدًا.',
                   'الخدمة حلوة والمكان نضيف، بس السعر شوية عالي.',
                   'Professional and quick. Recommended.',
                   'النتيجة عجبتني، هروح تاني أكيد.',
                   'The place was busy and it felt a little rushed.',
                   'Helpful and clear about what to do next. Thank you.'
               ])[1 + (abs(hashtext(b.id || 'comment')) % 10)],
               b."endAt" + interval '1 day', now()
        FROM "Booking" b
        WHERE b.status = 'COMPLETED'
          AND abs(hashtext(b.id)) % 100 < 62
          AND NOT EXISTS (SELECT 1 FROM "Review" r WHERE r."bookingId" = b.id)
    `);
    // a few providers answered
    await prisma.$executeRawUnsafe(`
        UPDATE "Review" r SET reply = (ARRAY[
                   'Thank you for the visit, see you next time.',
                   'شكرًا لزيارتك، تنورنا في أي وقت.',
                   'Thanks for the kind words, see you at the next appointment.',
                   'سعدنا بخدمتك، ونورتنا.'
               ])[1 + (abs(hashtext(r.id || 'reply')) % 4)],
               "repliedAt" = r."createdAt" + interval '1 day'
        WHERE abs(hashtext(r.id)) % 100 < 35 AND r.reply IS NULL
    `);

    // the API keeps these aggregates on every review write (reviews.service.ts); recount once here
    await prisma.$executeRawUnsafe(`
        UPDATE "Service" s
        SET "ratingCount" = a.c, "ratingSum" = a.s, "ratingAvg" = round(a.s::numeric / a.c, 2)
        FROM (SELECT "serviceId", count(*)::int AS c, sum(rating)::int AS s
              FROM "Review" WHERE "hiddenAt" IS NULL GROUP BY "serviceId") a
        WHERE a."serviceId" = s.id
    `);

    const [bookings, reviews] = await Promise.all([prisma.booking.count(), prisma.review.count()]);
    console.log(`Demo history: ${bookings} bookings, ${reviews} reviews over the last three months.`);
}

main()
    .catch((e) => {
        console.error(e);
        process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
