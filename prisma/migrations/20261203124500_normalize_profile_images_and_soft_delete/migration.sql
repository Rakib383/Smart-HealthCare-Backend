UPDATE "user" AS u
SET "image" = COALESCE(u."image", p."profilePhoto")
FROM "patient" AS p
WHERE p."userId" = u.id;

UPDATE "user" AS u
SET "image" = COALESCE(u."image", d."profilePhoto")
FROM "doctor" AS d
WHERE d."userId" = u.id;

UPDATE "user" AS u
SET "image" = COALESCE(u."image", a."profilePhoto")
FROM "admins" AS a
WHERE a."userId" = u.id;

UPDATE "user"
SET "deletedAt" = COALESCE("deletedAt", NOW())
WHERE "isDeleted" = true OR "status" = 'DELETED';

ALTER TABLE "patient"
    DROP COLUMN "profilePhoto";

ALTER TABLE "doctor"
    DROP COLUMN "profilePhoto";

ALTER TABLE "admins"
    DROP COLUMN "profilePhoto";

ALTER TABLE "user"
    DROP COLUMN "isDeleted";
