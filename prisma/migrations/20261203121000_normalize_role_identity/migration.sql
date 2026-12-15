UPDATE "user" AS u
SET
    "isDeleted" = u."isDeleted" OR p."isDeleted",
    "deletedAt" = COALESCE(u."deletedAt", p."deletedAt")
FROM "patient" AS p
WHERE p."userId" = u.id;

UPDATE "user" AS u
SET
    "isDeleted" = u."isDeleted" OR d."isDeleted",
    "deletedAt" = COALESCE(u."deletedAt", d."deletedAt")
FROM "doctor" AS d
WHERE d."userId" = u.id;

UPDATE "user" AS u
SET
    "isDeleted" = u."isDeleted" OR a."isDeleted",
    "deletedAt" = COALESCE(u."deletedAt", a."deletedAt")
FROM "admins" AS a
WHERE a."userId" = u.id;

ALTER TABLE "patient"
    DROP COLUMN "name",
    DROP COLUMN "email",
    DROP COLUMN "isDeleted",
    DROP COLUMN "deletedAt";

ALTER TABLE "doctor"
    DROP COLUMN "name",
    DROP COLUMN "email",
    DROP COLUMN "isDeleted",
    DROP COLUMN "deletedAt";

ALTER TABLE "admins"
    DROP COLUMN "name",
    DROP COLUMN "email",
    DROP COLUMN "isDeleted",
    DROP COLUMN "deletedAt";
