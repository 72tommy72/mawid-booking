-- Arabic content next to the English one, and Arabic-aware search.
--
-- The app is bilingual (a language switcher flips the whole UI without a reload), so translated
-- content lives in the row: every text column that renders on a screen gets an `<field>Ar` sibling
-- that is null when nobody wrote an Arabic version, and the client shows the English one then.
-- Category already worked this way (nameEn/nameAr).

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "nameAr" VARCHAR(100);

-- AlterTable
ALTER TABLE "Service" ADD COLUMN     "nameAr" VARCHAR(120),
ADD COLUMN     "descriptionAr" TEXT;

-- AlterTable
ALTER TABLE "ProviderProfile" ADD COLUMN     "businessNameAr" VARCHAR(120),
ADD COLUMN     "bioAr" VARCHAR(2000),
ADD COLUMN     "cityAr" VARCHAR(80),
ADD COLUMN     "areaAr" VARCHAR(80),
ADD COLUMN     "addressLineAr" VARCHAR(200);

-- AlterTable
ALTER TABLE "StaffMember" ADD COLUMN     "nameAr" VARCHAR(100),
ADD COLUMN     "titleAr" VARCHAR(100),
ADD COLUMN     "bioAr" VARCHAR(1000);

-- Arabic-aware search: one normalisation used for both the stored text and the typed term, so a
-- search matches however the word was written — with or without hamza (أ إ آ ا), with taa marbuta or
-- haa (ة ه), with yaa or alef maqsura (ي ى), with the hamza seats (ؤ و، ئ ي), with or without
-- diacritics and tatweel, and with Arabic-Indic or Western digits. Lower-cased for Latin text.
CREATE OR REPLACE FUNCTION mawid_normalize(input text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
    SELECT lower(
        trim(both ' ' from regexp_replace(
            -- diacritics (tashkeel) and tatweel are dropped, not turned into spaces
            regexp_replace(
                translate(
                    coalesce(input, ''),
                    'أإآٱةىؤئ٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹',
                    'ااااهيوي01234567890123456789'
                ),
                E'[\u064B-\u0652\u0670\u0640]',
                '',
                'g'
            ),
            E'\s+',
            ' ',
            'g'
        ))
    )
$$;

COMMENT ON FUNCTION mawid_normalize(text) IS
    'Arabic/Latin search normalisation: alef and hamza forms, taa marbuta, yaa, diacritics, tatweel, digits, case.';

-- Trigram indexes on the normalised text, so the LIKE '%term%' of the catalog search stays cheap
-- (the same trick as Service_name_trgm_idx for the un-normalised columns).
CREATE INDEX "Service_name_norm_trgm_idx" ON "Service" USING GIN (mawid_normalize(name) gin_trgm_ops);
CREATE INDEX "Service_nameAr_norm_trgm_idx" ON "Service" USING GIN (mawid_normalize("nameAr") gin_trgm_ops);
CREATE INDEX "Service_description_norm_trgm_idx" ON "Service" USING GIN (mawid_normalize(description) gin_trgm_ops);
CREATE INDEX "Service_descriptionAr_norm_trgm_idx" ON "Service" USING GIN (mawid_normalize("descriptionAr") gin_trgm_ops);
CREATE INDEX "User_name_norm_trgm_idx" ON "User" USING GIN (mawid_normalize(name) gin_trgm_ops);
CREATE INDEX "User_nameAr_norm_trgm_idx" ON "User" USING GIN (mawid_normalize("nameAr") gin_trgm_ops);
CREATE INDEX "ProviderProfile_businessName_norm_trgm_idx" ON "ProviderProfile" USING GIN (mawid_normalize("businessName") gin_trgm_ops);
CREATE INDEX "ProviderProfile_businessNameAr_norm_trgm_idx" ON "ProviderProfile" USING GIN (mawid_normalize("businessNameAr") gin_trgm_ops);
CREATE INDEX "StaffMember_name_norm_trgm_idx" ON "StaffMember" USING GIN (mawid_normalize(name) gin_trgm_ops);
CREATE INDEX "StaffMember_nameAr_norm_trgm_idx" ON "StaffMember" USING GIN (mawid_normalize("nameAr") gin_trgm_ops);
